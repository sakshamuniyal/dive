// Dive rules simulator. Six climbers, 60 s, shares pay finishing height (0..1), 0 on a fall.
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#define N 6
#define T 60
#define NS 10
static uint64_t S0=0x9E3779B97F4A7C15ULL;
static inline uint64_t rr(){S0^=S0<<13;S0^=S0>>7;S0^=S0<<17;return S0;}
static inline double U(){return (rr()>>11)*(1.0/9007199254740992.0);}
static double GS=1.0,GP=2.5,RS=0.003,RP0=0.008,RP1=0.012,L=1500,P0=0.5,FINE=0.25,ACC=100,ORD=100,SELF=1000,FIX=0,PAY=0,OWE=0,BURN=0,PRIZE=1e9,DIVE=1;static double amb,ambn;
static int MC=45;
static double DP[T+1][102];static char ACT[T+1][102];
static double SB[5]={.002,.003,.005,.006,.008},PBd[5]={.005,.009,.017,.029,.045};static int CAPALL=0;
static inline int bd(double h){int b=(int)(h/20);return b>4?4:b;}
static double rp(double h){return PBd[bd(h)];}static double rst(double h){return SB[bd(h)];}
static double dpv(int t,double h){if(h>=100)return 1;int i=(int)h;double f=h-i;return DP[t][i]*(1-f)+DP[t][i+1]*f;}
static void dp(){for(int h=0;h<=101;h++)DP[T][h]=h>=100?1:h/100.0;
 for(int t=T-1;t>=0;t--)for(int h=0;h<=101;h++){if(h>=100){DP[t][h]=1;continue;}
  double a=(1-rst(h))*dpv(t+1,h+GS),b=(1-rp(h))*dpv(t+1,h+GP);DP[t][h]=a>b?a:b;ACT[t][h]=b>a;}}
static const char*NM[NS]={"passive","honest climber","early diver","pump and dump","last-second diver","trader only","random newcomer","fake-out (short, then back self)","reckless (short self, push, never let go)","lazy (short self, never falls on purpose)"};
// learned beliefs
#define TB 12
#define HB 11
#define PB 10
static double Vs[TB][HB][PB],Vn[TB][HB][PB],Qs[TB][PB][40],Qn[TB][PB][40];
static inline int cl(int x,int a,int b){return x<a?a:x>b?b:x;}
typedef struct{int s;int t0,dur,jd;int push;}Strat; // parametrised diver when s>=100
typedef struct{double pay[N];int fell[N],dive[N],tf[N];double top;}Res;
static double stat_fall,stat_dive,stat_hfall,stat_hn,stat_acc,stat_accright,stat_bust,stat_trades;
static void round_(Strat*st,Res*R,int learn){
 double h[N]={0},y[N],n[N],cash[N],pos[N][N];int alive[N],done[N],fell[N],tf[N],dv[N];double pf[N],drop[N];int obs[N]={0};
 double hist[N][T+1];int acc[N][N];memset(acc,0,sizeof acc);memset(pos,0,sizeof pos);
 for(int i=0;i<N;i++){y[i]=L*sqrt((1-P0)/P0);n[i]=L*sqrt(P0/(1-P0));cash[i]=1000;alive[i]=1;done[i]=fell[i]=dv[i]=0;tf[i]=-1;pf[i]=drop[i]=0;}
 double own[N][N];memset(own,0,sizeof own);static int lt[N*T][4];int nl=0;int sb[N]={0};
 int jump_t[N];for(int i=0;i<N;i++){int s=st[i].s;jump_t[i]=999;
  if(s==2)jump_t[i]=10+rr()%4; if(s==3)jump_t[i]=36+rr()%10; if(s==4)jump_t[i]=46+rr()%10; if(s==110)jump_t[i]=st[i].t0+st[i].dur+st[i].jd;if(s==100)jump_t[i]=st[i].t0+st[i].dur+st[i].jd+rr()%3;}
 for(int t=0;t<T;t++){
  for(int i=0;i<N;i++)hist[i][t]=n[i]/(y[i]+n[i]);
  if(t<MC){int off=rr()%N;
   for(int k=0;k<N;k++){int i=(k+off)%N,s=st[i].s;double amt=ORD<cash[i]?ORD:cash[i];
    int tgt=-1,side=0;
    double ps=n[i]/(y[i]+n[i]);
    if(alive[i]&&!done[i]){ // own-stock plan
     if(s==1&&dpv(t,h[i])-ps>0.06){tgt=i;side=1;}
     if(s==2&&t<10){tgt=i;side=-1;}
     if(s==3){if(t>=25){if(t<jump_t[i]){tgt=i;side=-1;}} else if(t<4){tgt=i;side=1;}}
     if(s==4){if(t>=33){tgt=i;side=-1;}}
     if(s==7){if(t<4){tgt=i;side=-1;}else if(dpv(t,h[i])-ps>0.04){tgt=i;side=1;}}
     if(s==8&&t<10){tgt=i;side=-1;}
     if(s==9&&t<10){tgt=i;side=-1;}
     if(s==100&&t>=st[i].t0&&t<st[i].t0+st[i].dur){tgt=i;side=-1;}
     if(s==101&&t>=st[i].t0&&t<st[i].t0+st[i].dur&&dpv(t,h[i])>ps){tgt=i;side=1;}
     if(s==102){if(t>=st[i].t0&&t<st[i].t0+st[i].dur){tgt=i;side=-1;}else if(t>=st[i].t0+st[i].dur+st[i].jd&&dpv(t,h[i])-ps>0.04){tgt=i;side=1;}}
    }
    if(tgt==i&&own[i][i]>=SELF-1)tgt=-1;
    if(s==111&&alive[0]&&!done[0]&&t>=st[i].t0&&own[i][0]<(CAPALL?SELF-1:1e9)){tgt=0;side=-1;}
    if(s==6){ if(U()<0.3){tgt=rr()%N;side=(rr()&1)?1:-1;if(!alive[tgt]||done[tgt])tgt=-1;} }
    else if(tgt<0&&s!=0){ // trade others on learned value
     if((s==4||s==3)&&cash[i]<500){} // keep chips back for own short
     else{double best=0.06;for(int j=0;j<N;j++)if(j!=i&&alive[j]&&!done[j]&&!(CAPALL&&own[i][j]>=SELF-1)){double p=n[j]/(y[j]+n[j]);
      int a=cl(t/5,0,TB-1),b=cl((int)(h[j]/10),0,HB-1),c=cl((int)(p*PB),0,PB-1);
      double v=(Vs[a][b][c]+20*p)/(Vn[a][b][c]+20);double e=v-p;e+=0.03*(U()-0.5);
      if(fabs(e)>best){best=fabs(e);tgt=j;side=e>0?1:-1;}}}
    }
    if(tgt>=0&&(tgt==i||CAPALL)){double lft=SELF-own[i][tgt];if(lft<1)tgt=-1;else if(amt>lft)amt=lft;}if(tgt<0||amt<1)continue;own[i][tgt]+=amt; stat_trades++;
    double*Y=&y[tgt],*M=&n[tgt];double K=*Y**M,out; // FPMM
    if(side>0){out=amt+*Y-K/(*M+amt);*M+=amt;*Y=K/ *M;pos[i][tgt]+=out;cash[i]-=amt;if(pos[i][tgt]-out<0){double m=-(pos[i][tgt]-out);if(m>out)m=out;cash[i]+=m;}}
    else{out=amt+*M-K/(*Y+amt);*Y+=amt;*M=K/ *Y;pos[i][tgt]-=out;cash[i]-=amt;if(pos[i][tgt]+out>0){double m=pos[i][tgt]+out;if(m>out)m=out;cash[i]+=m;}}
   }
  }
  if(learn)for(int j=0;j<N;j++)if(alive[j]&&!done[j]&&t<MC){double p=n[j]/(y[j]+n[j]);lt[nl][0]=cl(t/5,0,TB-1);lt[nl][1]=cl((int)(h[j]/10),0,HB-1);lt[nl][2]=cl((int)(p*PB),0,PB-1);lt[nl][3]=j;nl++;}
  for(int i=0;i<N;i++)if(alive[i]&&!done[i]){int s=st[i].s,push=0,let=0;
   if(s==1||s==7||s==3||s==4||s>=100)push=ACT[t][cl((int)h[i],0,101)];
   if(s==6)push=U()<0.4; if(s==8)push=1; if(s==2)push=t>5; if(s==9)push=0;
   if(t>=jump_t[i])let=1; if(s==6&&U()<0.004)let=1;
   double r=push?rp(h[i]):rst(h[i]);
   if(let||U()<r){alive[i]=0;fell[i]=1;tf[i]=t;pf[i]=n[i]/(y[i]+n[i]);drop[i]=hist[i][t>8?t-8:0]-pf[i];obs[i]=push+2*bd(h[i]);dv[i]=pos[i][i]<-DIVE;sb[i]=0;{int a=cl(t/5,0,TB-1),c=cl((int)(pf[i]*PB),0,PB-1),d=cl((int)((drop[i]+0.1)*10),0,3)+4*obs[i];double q=(Qs[a][c][d]+1)/(Qn[a][c][d]+2);amb+=q>0.2&&q<0.8;ambn++;}
     for(int j=0;j<N;j++)if(j!=i&&st[j].s!=0){int a=cl(t/5,0,TB-1),c=cl((int)(pf[i]*PB),0,PB-1),d=cl((int)((drop[i]+0.1)*10),0,3)+4*obs[i];
      double q=(Qs[a][c][d]+2)/(Qn[a][c][d]+4);double fineest=FIX>0?FIX:FINE*1000;
      if(st[j].s==111&&i==0)acc[j][i]=st[j].push;else if(s>=0&&(st[j].s==6?U()<0.3:q*fineest/2.5-(1-q)*ACC>0))acc[j][i]=1;}
   }else{h[i]+=push?GP:GS;if(h[i]>=100){h[i]=100;done[i]=1;}}}
 }
 double W[N],tot=0,v[N];for(int i=0;i<N;i++)v[i]=fell[i]?0:h[i]/100;
 for(int i=0;i<N;i++){W[i]=cash[i];for(int j=0;j<N;j++)W[i]+=pos[i][j]>0?pos[i][j]*v[j]:-pos[i][j]*(1-v[j]);}
 double D[N]={0};
 for(int i=0;i<N;i++)if(fell[i]){int k=0;for(int j=0;j<N;j++)k+=acc[j][i];stat_acc+=k;
  if(k){if(dv[i]){double f=FIX>0?(FIX<W[i]?FIX:W[i]):FINE*W[i];D[i]-=f;for(int j=0;j<N;j++)if(acc[j][i])D[j]+=f/k<PRIZE?f/k:PRIZE;stat_accright+=k;stat_bust++;}
        else for(int j=0;j<N;j++)if(acc[j][i]){double a=ACC<W[j]?ACC:W[j];D[j]-=a;if(BURN<1)D[i]+=a;}}}
 for(int i=0;i<N;i++){W[i]+=D[i];W[i]-=OWE;if(W[i]<0)W[i]=0;tot+=W[i];}
 if(PAY>0){int q=(int)PAY;double ww[N];for(int i=0;i<N;i++){int b=0;for(int j=0;j<N;j++)b+=W[j]>W[i]||(W[j]==W[i]&&j<i);ww[i]=b<q?W[i]:0;}tot=0;for(int i=0;i<N;i++){W[i]=ww[i];tot+=W[i];}}R->top=0;if(tot<1){for(int i=0;i<N;i++)W[i]=1;tot=N;}for(int i=0;i<N;i++){R->pay[i]=N*W[i]/tot;R->fell[i]=fell[i];R->dive[i]=dv[i];R->tf[i]=tf[i];if(R->pay[i]>R->top)R->top=R->pay[i];
  stat_fall+=fell[i];stat_dive+=fell[i]&&dv[i];if(st[i].s==1){stat_hn++;stat_hfall+=fell[i];}}
 if(learn){for(int k=0;k<nl;k++){Vs[lt[k][0]][lt[k][1]][lt[k][2]]+=v[lt[k][3]];Vn[lt[k][0]][lt[k][1]][lt[k][2]]++;}
  for(int i=0;i<N;i++)if(fell[i]){int a=cl(tf[i]/5,0,TB-1),c=cl((int)(pf[i]*PB),0,PB-1),d=cl((int)((drop[i]+0.1)*10),0,3)+4*obs[i];Qs[a][c][d]+=dv[i];Qn[a][c][d]++;}}
}
static void decay(double f){for(int a=0;a<TB;a++){for(int b=0;b<HB;b++)for(int c=0;c<PB;c++){Vs[a][b][c]*=f;Vn[a][b][c]*=f;}for(int c=0;c<PB;c++)for(int d=0;d<40;d++){Qs[a][c][d]*=f;Qn[a][c][d]*=f;}}}
#define KM 40
static Strat PL[KM];static int K=0;
static int pick(double*w,int n){double u=U(),s=0;for(int i=0;i<n;i++){s+=w[i];if(u<s)return i;}return 0;}
static Strat mk(int i){if(i<NS){Strat q={i,0,0,0,0};return q;}return PL[i-NS];}
static void clr(){stat_fall=stat_dive=stat_hfall=stat_hn=stat_acc=stat_accright=stat_bust=stat_trades=0;amb=ambn=0;}
int main(int c,char**v){
 for(int i=1;i<c;i++){double x=atof(strchr(v[i],'=')+1);
  if(!strncmp(v[i],"L=",2))L=x;else if(!strncmp(v[i],"P0=",3))P0=x;else if(!strncmp(v[i],"FINE=",5))FINE=x;else if(!strncmp(v[i],"ACC=",4))ACC=x;else if(!strncmp(v[i],"MC=",3))MC=x;
  else if(!strncmp(v[i],"GP=",3))GP=x;else if(!strncmp(v[i],"RS=",3))RS=x;else if(!strncmp(v[i],"RP0=",4))RP0=x;else if(!strncmp(v[i],"RP1=",4))RP1=x;else if(!strncmp(v[i],"GS=",3))GS=x;else if(!strncmp(v[i],"ORD=",4))ORD=x;else if(!strncmp(v[i],"SELF=",5))SELF=x;else if(!strncmp(v[i],"CAPALL=",7))CAPALL=x;else if(!strncmp(v[i],"BURN=",5))BURN=x;else if(!strncmp(v[i],"OWE=",4))OWE=x;else if(!strncmp(v[i],"PAY=",4))PAY=x;else if(!strncmp(v[i],"FIX=",4))FIX=x;else if(!strncmp(v[i],"PRIZE=",6))PRIZE=x;else if(!strncmp(v[i],"DIVE=",5))DIVE=x;else if(!strncmp(v[i],"SEED=",5))S0^=(uint64_t)x*7919;}
 dp();double w[NS];for(int i=0;i<NS;i++)w[i]=1.0/NS;double m[NS];Res R;Strat st[N];
 // honest baseline
 {int f=0,su=0;double ev=0;int G=40000;for(int g=0;g<G;g++){double h=0;int a=1;for(int t=0;t<T&&a&&h<100;t++){int p=ACT[t][(int)h];if(U()<(p?rp(h):rst(h)))a=0;else h+=p?GP:GS;}if(h>100)h=100;f+=!a;su+=a&&h>=100;if(a)ev+=h;}
  printf("honest climb: expected height %.0f, falls %.0f%%, summits %.0f%% | DP value %.2f\n",ev/G,100.0*f/G,100.0*su/G,DP[0][0]);}
 double W2[NS+KM];for(int i=0;i<NS;i++)W2[i]=1.0/NS;Strat ss;int ROUNDS=getenv("DO")?atoi(getenv("DO")):14;double best=9;int id[N];
 for(int rd=0;rd<=ROUNDS;rd++){int n=NS+K;double fl=0.002;
  for(int it=0;it<(rd?110:220);it++){double s[NS+KM]={0},k[NS+KM]={0};decay(0.85);
   for(int g=0;g<900;g++){for(int i=0;i<N;i++){id[i]=U()<0.04?rr()%n:pick(W2,n);st[i]=mk(id[i]);}round_(st,&R,1);for(int i=0;i<N;i++){s[id[i]]+=R.pay[i];k[id[i]]++;}}
   double z=0;for(int i=0;i<n;i++){double m=k[i]>0?s[i]/k[i]:1;W2[i]*=exp(0.10*(m-1));if(W2[i]<fl)W2[i]=fl;z+=W2[i];}for(int i=0;i<n;i++)W2[i]/=z;}
  // best deviation on a grid, three families
  best=0;Strat bs={0};for(int f=100;f<=102;f++)for(int t0=0;t0<MC;t0+=5)for(int d=3;d<=13;d+=5)for(int j=0;j<=15;j+=5){if(f==101&&j)continue;if(f==100&&t0+d+j>=T-2)continue;double a=0;int H=1200;
    for(int g=0;g<H;g++){for(int i=0;i<N;i++)st[i]=mk(pick(W2,n));st[0]=(Strat){f,t0,d,j,0};round_(st,&R,0);a+=R.pay[0];}a/=H;if(a>best){best=a;bs=st[0];bs=(Strat){f,t0,d,j,0};}}
  {double a=0;int H=12000;for(int g=0;g<H;g++){for(int i=0;i<N;i++)st[i]=mk(pick(W2,n));st[0]=bs;round_(st,&R,0);a+=R.pay[0];}best=a/H;}
  if(getenv("TRACE"))printf("  round %2d: best new plan %s start %ds for %ds then +%ds -> %.2f\n",rd,bs.s==100?"dive":bs.s==101?"back self":"short then back self",bs.t0,bs.dur,bs.jd,best);
  if(rd==ROUNDS)break; if(K<KM){PL[K]=bs;W2[NS+K]=0.04;K++;}
 }
 int n=NS+K;clr();int G=40000;double tops=0,win=0;double sp[NS+KM]={0},kp[NS+KM]={0},sd[NS+KM]={0};double dp1=0,dk=0,hp=0,hk=0,paid[4]={0};double nw=0,nwk=0;
 for(int g=0;g<G;g++){for(int i=0;i<N;i++){id[i]=pick(W2,n);st[i]=mk(id[i]);}round_(st,&R,0);tops+=R.top;for(int i=0;i<N;i++){sp[id[i]]+=R.pay[i];sd[id[i]]+=R.pay[i]*R.pay[i];kp[id[i]]++;win+=R.pay[i]>1;if(R.dive[i]&&R.fell[i]){dp1+=R.pay[i];dk++;}else{hp+=R.pay[i];hk++;}}}
 double bt=stat_bust/stat_dive,ar=stat_accright/stat_acc,af=stat_acc/stat_fall,fa=stat_fall/G/N,ds=stat_dive/stat_fall,tr=stat_trades/G;
 for(int g=0;g<12000;g++){for(int i=0;i<N;i++)st[i]=mk(pick(W2,n));st[0]=mk(6);round_(st,&R,0);nw+=R.pay[0];nwk++;}
 double pv=0;for(int g=0;g<12000;g++){for(int i=0;i<N;i++)st[i]=mk(pick(W2,n));st[0]=mk(0);round_(st,&R,0);pv+=R.pay[0];}pv/=12000;
 for(int i=1;i<c;i++)printf("%s ",v[i]);
 printf("\n   fall %.0f%% | of falls, dives %.0f%% | accuse/fall %.1f right %.0f%% | divers busted %.0f%% | diver avg %.2f other avg %.2f | top %.2fx, in profit %.0f%% | newcomer %.2f idle %.2f | unclear falls %.0f%% | BEST EXPLOIT %.2f\n",100*fa,100*ds,af,100*ar,100*bt,dp1/dk,hp/hk,tops/G,100*win/G/N,nw/nwk,pv,100*amb/ambn,best);
 if(getenv("SKILL")){for(int q=0;q<3;q++){int who=q==0?1:q==1?5:0;double a=0;for(int g=0;g<30000;g++){for(int i=0;i<N;i++)st[i]=mk(6);st[0]=mk(who);round_(st,&R,0);a+=R.pay[0];}printf("   vs five random newcomers: %s %.2f\n",NM[who],a/30000);}
  int hist[7]={0};for(int g=0;g<30000;g++){for(int i=0;i<N;i++)st[i]=mk(pick(W2,n));round_(st,&R,0);int f=0;for(int i=0;i<N;i++)f+=R.fell[i];hist[f]++;}printf("   falls per round:");for(int i=0;i<7;i++)printf(" %d:%.0f%%",i,hist[i]/300.0);printf("\n");}
 for(int var=0;var<2;var++){double bc=0;int b0=0,b1=0,b2=0;for(int t0=0;t0<=30;t0+=10)for(int d=4;d<=12;d+=4)for(int j=0;j<=10;j+=5){if(t0+d+j>57)continue;double a=0;int H=6000;for(int g=0;g<H;g++){for(int i=0;i<N;i++)st[i]=mk(pick(W2,n));st[0]=(Strat){var?100:110,t0,d,j,0};st[1]=(Strat){111,t0,d,j,var};round_(st,&R,0);a+=(R.pay[0]+R.pay[1])/2;}a/=H;if(a>bc){bc=a;b0=t0;b1=d;b2=j;}}
  {double a=0;int H=40000;for(int g=0;g<H;g++){for(int i=0;i<N;i++)st[i]=mk(pick(W2,n));st[0]=(Strat){var?100:110,b0,b1,b2,0};st[1]=(Strat){111,b0,b1,b2,var};round_(st,&R,0);a+=(R.pay[0]+R.pay[1])/2;}bc=a/H;}
  printf("   colluding friends, %s: %.2f each\n",var?"both short the jumper, partner claims the fine":"only the partner shorts",bc);}
 if(getenv("MIX"))for(int i=0;i<n;i++)if(W2[i]>0.015){if(i<NS)printf("     %4.1f%% %.2f sd %.2f %s\n",100*W2[i],sp[i]/kp[i],sqrt(sd[i]/kp[i]-pow(sp[i]/kp[i],2)),NM[i]);else printf("     %4.1f%% %.2f sd %.2f plan: %s start %d for %d then +%d\n",100*W2[i],sp[i]/kp[i],sqrt(sd[i]/kp[i]-pow(sp[i]/kp[i],2)),PL[i-NS].s==100?"dive":PL[i-NS].s==101?"back self":"short then back self",PL[i-NS].t0,PL[i-NS].dur,PL[i-NS].jd);}
}
